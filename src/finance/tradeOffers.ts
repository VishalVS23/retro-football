/**
 * Trade offers TO the user (Stage 6d-3a). Pure logic, no Phaser.
 *
 * The user puts players on the TRADE BLOCK (`Team.block`). After each week while trading is open (and
 * each free agency day), AI teams that want one of them may send an offer built from their own players
 * and picks: what the user's side would want for him (`askingPackage` from the user's point of view),
 * as long as the AI team still comes out ahead by its own values. Now and then a contender also makes
 * an unsolicited offer for one of the user's starters who isn't on the block.
 *
 * Offers live in `League.offers`. Each round of new offers first expires the old ones (so an offer
 * lasts one week, or one free agency day). Accepting re-checks the trade (rosters, cap, who's still
 * there) and makes it.
 */
import { createRng, type Rng } from '../sim/rng';
import { currentAbility } from '../players/player';
import type { League } from '../league/league';
import { yearsLeft } from './contracts';
import { checkTrade, executeTrade, pickId, pickValue, playerValue, tradeValues, type Check, type Trade, type TradeCtx } from './trades';

export const OFFERS = {
  /** Most offers a round for players on the block. */
  blockMax: 2,
  /** Chance a round of an unsolicited offer for a starter not on the block (about every other week). */
  unsolicitedChance: 0.5,
  /** Unsolicited offers are for players this good or better. */
  unsolicitedMinRating: 12,
  /** The buyer is one of the teams that value him most (this many). */
  buyerChoices: 3,
  /** Each offer aims for a level (the user's net gain / what he gives) between these: low = a lowball. */
  aimLow: -0.15,
  aimHigh: 0.2,
  /** An offer that falls short of its aim by more than this isn't sent; at most this many pieces. */
  missBy: 0.12,
  maxPieces: 3,
  /** The assistant GM's words (net gain for you / what you give): >= good = GOOD FOR YOU, >= -fair = FAIR. */
  goodShare: 0.1,
  fairShare: 0.1,
  /** Finished offers kept (newest), for the inbox buttons. */
  keep: 40,
};

const OFFER_SALT = 0x0ffe75;

export type OfferStatus = 'pending' | 'accepted' | 'declined' | 'expired';

export interface TradeOffer {
  id: number;
  year: number;
  /** The season week it was made in (23 = the offseason). */
  week: number;
  /** The AI team making it (`trade.a`); the user is `trade.b`. */
  from: number;
  trade: Trade;
  /** The user's player it's for. */
  target: number;
  /** For a player who wasn't on the block. */
  unsolicited: boolean;
  status: OfferStatus;
}

/** The user's trade block: players still on his active roster. */
export function blockOf(league: League, team: number): number[] {
  const t = league.teams[team];
  return (t.block ?? []).filter((id) => t.roster.includes(id));
}

export const onBlock = (league: League, team: number, id: number) => blockOf(league, team).includes(id);

/** Puts him on / takes him off the block. Returns whether he's on it now. */
export function toggleBlock(league: League, team: number, id: number): boolean {
  const t = league.teams[team];
  const now = blockOf(league, team);
  if (now.includes(id)) {
    t.block = now.filter((x) => x !== id);
    return false;
  }
  if (!t.roster.includes(id)) return false;
  t.block = [...now, id];
  return true;
}

/** Every pending offer runs out (a new round is coming, or the window closed). */
export function expireOffers(league: League): number {
  let n = 0;
  for (const o of league.offers ?? [])
    if (o.status === 'pending') {
      o.status = 'expired';
      n++;
    }
  return n;
}

export type OfferKey = 'good' | 'fair' | 'bad';
export const OFFER_WORDS: Record<OfferKey, string> = { good: 'GOOD FOR YOU', fair: 'FAIR', bad: 'BAD FOR YOU' };

/** The user's assistant GM on a trade, from the user's side (`team`). */
export function offerView(league: League, ctx: TradeCtx, t: Trade, team: number): OfferKey {
  const v = tradeValues(league, ctx, t, team);
  const r = (v.get - v.give) / Math.max(Math.abs(v.give), 5000);
  return r >= OFFERS.goodShare ? 'good' : r >= -OFFERS.fairShare ? 'fair' : 'bad';
}

const tradeable = (league: League, ctx: TradeCtx, id: number) => {
  const p = league.players[id];
  return !!p?.contract && !p.extension && yearsLeft(p.contract, ctx.season) > 0;
};

/** An offer from one of `buyers` for the user's player, or null. */
function buildOffer(league: League, ctx: TradeCtx, rng: Rng, user: number, target: number, buyers: number[]): Trade | null {
  const p = league.players[target];
  const ranked = buyers
    .map((b) => ({ b, v: playerValue(league, ctx, p, b) }))
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, OFFERS.buyerChoices);
  // The teams that value him most, in a random order: the first one that can put an offer together.
  for (let i = ranked.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [ranked[i], ranked[j]] = [ranked[j], ranked[i]];
  }
  for (const { b } of ranked) {
    const t = offerFrom(league, ctx, rng, user, target, b);
    if (t) return t;
  }
  return null;
}

/** A GM chasing a player he wants pays up to break-even by his own values (no winning margin). */
function buyerOk(league: League, ctx: TradeCtx, t: Trade, buyer: number): boolean {
  const v = tradeValues(league, ctx, t, buyer);
  return v.get >= v.give;
}

/** `buyer`'s offer for the user's player, or null. */
function offerFrom(league: League, ctx: TradeCtx, rng: Rng, user: number, target: number, buyer: number): Trade | null {
  // What he gives: the pieces the user values most compared with what they cost him (picks a rebuilder
  // loves, depth players buried on his roster), added while he still comes out ahead, until the offer
  // reaches the level he's aiming for this time (from a lowball to a good offer).
  const aim = OFFERS.aimLow + rng.next() * (OFFERS.aimHigh - OFFERS.aimLow);
  const t: Trade = { a: { team: buyer, players: [], picks: [] }, b: { team: user, players: [target], picks: [] } };
  const pickOf = (id: string) => (league.picks ?? []).find((k) => pickId(k) === id)!;
  const cands = [
    ...league.teams[buyer].roster.filter((id) => tradeable(league, ctx, id)).map((id) => ({ player: id as number | null, pick: null as string | null })),
    ...(league.picks ?? []).filter((k) => k.owner === buyer).map((k) => ({ player: null as number | null, pick: pickId(k) as string | null })),
  ]
    .map((c) => ({
      ...c,
      mine: c.player !== null ? playerValue(league, ctx, league.players[c.player], user) : pickValue(ctx, pickOf(c.pick!), user),
      his: c.player !== null ? playerValue(league, ctx, league.players[c.player], buyer) : pickValue(ctx, pickOf(c.pick!), buyer),
    }))
    .filter((c) => c.mine > 0)
    .sort((a, b) => b.mine - b.his - (a.mine - a.his));
  const ratio = () => {
    const v = tradeValues(league, ctx, t, user);
    return (v.get - v.give) / Math.max(Math.abs(v.give), 5000);
  };
  let pieces = 0;
  for (const c of cands) {
    if (pieces >= OFFERS.maxPieces || ratio() >= aim) break;
    if (c.player !== null) t.a.players.push(c.player);
    else t.a.picks.push(c.pick!);
    if (!buyerOk(league, ctx, t, buyer) || !checkTrade(league, ctx, t).ok) {
      if (c.player !== null) t.a.players.pop();
      else t.a.picks.pop();
      continue;
    }
    pieces++;
  }
  // Well short of what he meant to offer (he values the player less than the user does): no offer.
  if (!pieces || ratio() < aim - OFFERS.missBy || !checkTrade(league, ctx, t).ok) return null;
  return t;
}

/**
 * A round of offers to the user: up to OFFERS.blockMax for players on his block, and (sometimes) one
 * unsolicited offer from a contender. Adds them to `league.offers` (pending) and returns them.
 * Call `expireOffers` first.
 */
export function makeOffers(league: League, seed: number, ctx: TradeCtx, user: number, week: number, salt: number): TradeOffer[] {
  const rng = createRng((seed ^ OFFER_SALT ^ Math.imul(ctx.year, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0);
  const all = league.offers ?? [];
  let nextId = all.reduce((m, o) => Math.max(m, o.id), 0) + 1;
  const made: TradeOffer[] = [];
  const busy = new Set(all.filter((o) => o.status === 'pending').map((o) => o.target));
  const usedBuyers = new Set(all.filter((o) => o.status === 'pending').map((o) => o.from));
  const ai = league.teams.map((t) => t.id).filter((id) => id !== user);
  const add = (target: number, buyers: number[], unsolicited: boolean) => {
    const t = buildOffer(
      league,
      ctx,
      rng,
      user,
      target,
      buyers.filter((b) => !usedBuyers.has(b)),
    );
    if (!t) return;
    const o: TradeOffer = { id: nextId++, year: ctx.year, week, from: t.a.team, trade: t, target, unsolicited, status: 'pending' };
    made.push(o);
    busy.add(target);
    usedBuyers.add(o.from);
  };
  const block = blockOf(league, user).filter((id) => tradeable(league, ctx, id) && !busy.has(id));
  for (let i = block.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [block[i], block[j]] = [block[j], block[i]];
  }
  for (const id of block) {
    if (made.length >= OFFERS.blockMax) break;
    add(id, ai, false);
  }
  if (rng.next() < OFFERS.unsolicitedChance) {
    const onB = new Set(blockOf(league, user));
    const wanted = league.teams[user].roster.filter((id) => !onB.has(id) && !busy.has(id) && tradeable(league, ctx, id) && currentAbility(league.players[id]) >= OFFERS.unsolicitedMinRating);
    const contenders = ai.filter((id) => ctx.plans[id] === 'contend');
    if (wanted.length && contenders.length) add(wanted[rng.int(0, wanted.length - 1)], contenders, true);
  }
  league.offers = [...all, ...made];
  return made;
}

/** Is `t` exactly this offer (same players and picks each way, either side order)? */
export function sameTrade(o: TradeOffer, t: Trade): boolean {
  const key = (s: { team: number; players: number[]; picks: string[] }) => `${s.team}|${[...s.players].sort((a, b) => a - b).join(',')}|${[...s.picks].sort().join(',')}`;
  const a = [key(o.trade.a), key(o.trade.b)].sort().join('/');
  return a === [key(t.a), key(t.b)].sort().join('/');
}

/** Is a pending offer still possible (players still there, rosters, cap)? */
export function offerCheck(league: League, ctx: TradeCtx, o: TradeOffer): Check {
  if (o.status !== 'pending') return { ok: false, reason: `THIS OFFER IS ${o.status.toUpperCase()}` };
  return checkTrade(league, ctx, o.trade);
}

/** ACCEPT: makes the trade if it's still possible. */
export function acceptOffer(league: League, ctx: TradeCtx, id: number): Check {
  const o = (league.offers ?? []).find((x) => x.id === id);
  if (!o) return { ok: false, reason: 'THIS OFFER IS GONE' };
  const c = offerCheck(league, ctx, o);
  if (!c.ok) return c;
  executeTrade(league, ctx, o.trade);
  o.status = 'accepted';
  // Players who just left can't be in another offer.
  const gone = new Set([...o.trade.a.players, ...o.trade.b.players]);
  for (const x of league.offers ?? []) if (x.status === 'pending' && [...x.trade.a.players, ...x.trade.b.players].some((p) => gone.has(p))) x.status = 'expired';
  const team = league.teams[o.trade.b.team];
  if (team.block) team.block = team.block.filter((p) => !gone.has(p));
  return { ok: true };
}

export function declineOffer(league: League, id: number): boolean {
  const o = (league.offers ?? []).find((x) => x.id === id);
  if (!o || o.status !== 'pending') return false;
  o.status = 'declined';
  return true;
}

/** Keeps every pending offer and the newest OFFERS.keep finished ones. */
export function pruneOffers(league: League): void {
  const all = league.offers ?? [];
  const done = all.filter((o) => o.status !== 'pending').slice(-OFFERS.keep);
  league.offers = all.filter((o) => o.status === 'pending' || done.includes(o));
}

const STATUSES: OfferStatus[] = ['pending', 'accepted', 'declined', 'expired'];

/** Drops damaged offers (old saves have none). */
export function sanitizeOffers(v: unknown, players: number, teams: number): TradeOffer[] {
  if (!Array.isArray(v)) return [];
  const okP = (x: unknown) => Number.isInteger(x) && (x as number) >= 0 && (x as number) < players;
  const okT = (x: unknown) => Number.isInteger(x) && (x as number) >= 0 && (x as number) < teams;
  const okSide = (s: unknown) => {
    const o = s as { team?: unknown; players?: unknown; picks?: unknown } | null;
    return !!o && okT(o.team) && Array.isArray(o.players) && o.players.every(okP) && Array.isArray(o.picks) && o.picks.every((p) => typeof p === 'string');
  };
  return v.filter(
    (o): o is TradeOffer =>
      !!o &&
      typeof o === 'object' &&
      Number.isInteger(o.id) &&
      Number.isInteger(o.year) &&
      Number.isInteger(o.week) &&
      okT(o.from) &&
      okP(o.target) &&
      STATUSES.includes(o.status) &&
      typeof o.unsolicited === 'boolean' &&
      !!o.trade &&
      okSide(o.trade.a) &&
      okSide(o.trade.b),
  );
}
