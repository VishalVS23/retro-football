/**
 * League trades between AI teams, trade rumours and deadline day (Stage 6d-3b). Pure logic, no Phaser.
 *
 * - A round of league trades: in the offseason (when free agency opens, when a new season starts) one
 *   try; after a week in weeks 1-8 a try a third of the time; each deadline-day hour 0-2 tries. Each try
 *   is `aiTrades` (a rebuilding / retooling team sells a veteran starter to a contender), so it can come
 *   up empty. About 5-10 trades a season.
 * - Rumours (after weeks 5, 6, 7): 1-2 veteran starters on rebuilding / retooling teams are "being
 *   shopped". Always true: they go on `League.shopping` and league trades try them first.
 * - Deadline day: after week 8's games, `Season.deadlineHour` 1..DEADLINE_HOURS; trading stays open
 *   until the last hour is done, then closes until the season ends.
 */
import { createRng } from '../sim/rng';
import { currentAbility } from '../players/player';
import { PEAK_AGE } from '../players/positions';
import type { League } from '../league/league';
import { aiTrades, DEADLINE_HOURS, playerValue, TRADE_DEADLINE_WEEK, type Trade, type TradeCtx } from './trades';

export { DEADLINE_HOURS };

export const LEAGUE_TRADES = {
  /** Chance of a try after a week in weeks 1-8. */
  weekChance: 1 / 3,
  /** Tries per deadline-day hour: 0..this. */
  deadlineMax: 2,
  /** Rumours after weeks 5, 6, 7 (entering weeks 6-8): 1..this. */
  rumourMax: 2,
  /** A shopped player: past his peak or at it, this good or better (as `aiTrades` sells). */
  rumourMinRating: 12,
};

const LT_SALT = 0x1ea9e7;

export type RoundKind = 'offseason' | 'week' | 'deadline';

/** Deadline day is going on (trading open in week 9 until the last hour is done). */
export const deadlineActive = (week: number, deadlineHour: number | undefined) => week === TRADE_DEADLINE_WEEK + 1 && deadlineHour !== undefined && deadlineHour >= 1 && deadlineHour <= DEADLINE_HOURS;

const rngFor = (seed: number, year: number, salt: number) => createRng((seed ^ LT_SALT ^ Math.imul(year, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0);

/** Shopped players still on a team that isn't contending (the rest drop off). */
export function shoppedPlayers(league: League, ctx: TradeCtx): number[] {
  const left = (league.shopping ?? []).filter((id) => {
    const t = league.teams.find((x) => x.roster.includes(id));
    return t && ctx.plans[t.id] !== 'contend' && t.id !== ctx.user && league.players[id].contract && !league.players[id].extension;
  });
  league.shopping = left;
  return left;
}

/** A round of league trades (none involve `user`). Returns the trades made. */
export function leagueTradeRound(league: League, seed: number, ctx: TradeCtx, user: number | null, kind: RoundKind, salt: number): Trade[] {
  const rng = rngFor(seed, ctx.year, salt);
  const tries = kind === 'offseason' ? 1 : kind === 'week' ? (rng.next() < LEAGUE_TRADES.weekChance ? 1 : 0) : rng.int(0, LEAGUE_TRADES.deadlineMax);
  if (!tries) return [];
  const prefer = kind === 'offseason' ? [] : shoppedPlayers(league, ctx);
  const done = aiTrades(league, seed, ctx, tries, user, 1000 + salt, prefer);
  shoppedPlayers(league, ctx); // traded players drop off the list
  return done;
}

/** Rumours: 1-2 veteran starters on non-contending teams, added to `league.shopping`. */
export function makeRumours(league: League, seed: number, ctx: TradeCtx, user: number | null, salt: number): { team: number; player: number }[] {
  const rng = rngFor(seed, ctx.year, 5000 + salt);
  const already = new Set(shoppedPlayers(league, ctx));
  const contenders = league.teams.filter((t) => ctx.plans[t.id] === 'contend').map((t) => t.id);
  const cands = league.teams
    .filter((t) => t.id !== user && ctx.plans[t.id] !== 'contend')
    .flatMap((t) =>
      t.roster
        .map((id) => league.players[id])
        .filter((p) => !already.has(p.id) && p.contract && !p.extension && p.age - PEAK_AGE[p.position] >= 0 && currentAbility(p) >= LEAGUE_TRADES.rumourMinRating)
        .map((p) => ({ team: t.id, player: p.id, v: Math.max(0, ...contenders.map((c) => playerValue(league, ctx, p, c))) })),
    )
    .filter((c) => c.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, 8);
  const n = Math.min(cands.length, rng.int(1, LEAGUE_TRADES.rumourMax));
  const out: { team: number; player: number }[] = [];
  for (let i = 0; i < n; i++) {
    const c = cands.splice(rng.int(0, cands.length - 1), 1)[0];
    out.push({ team: c.team, player: c.player });
  }
  league.shopping = [...already, ...out.map((x) => x.player)];
  return out;
}
