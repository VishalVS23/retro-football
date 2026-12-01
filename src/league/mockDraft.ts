/**
 * Draft order, team needs and mock drafts (Stage 7c). Pure logic, no dice. Draft day (7d) uses the
 * same order and needs.
 *
 * Order: teams that missed the playoffs first (worst record first), then the playoff teams by how
 * far they got (Wild Card losers ... the runner-up, the champion last), worst record first in each
 * group. During the season (no playoffs yet) it's simply the standings, worst first.
 * Needs: how far a team's starter(s) at a position are below the league's average starter there.
 * A mock draft = the media board (college tape + combine) bent toward each team's needs.
 */
import { POSITIONS, STARTERS, type Position } from '../players/positions';
import { depthChart, type League } from './league';
import { rankTeams, standingRows, type Season } from './season';
import { playoffResult } from './playoffs';
import { classProspects } from './draftClass';
import { SCOUT, boardOrder, ratingEstimate } from './prospects';
import { mediaKnow } from './combine';

export const MOCK = {
  /** A need adds up to this many rating points to a prospect's score for that team. */
  maxNeedBonus: 2.5,
  /** Kickers and punters: needs count this much. */
  kickerNeedShare: 0.5,
  /** A team picks from the board's best (pick number + reach) players. */
  reach: 12,
  /** A need this big is "needs a QB" in the mock's words. */
  needWords: 1.2,
};

/** The order teams pick in each round, by original team (trades change who owns a pick, not the order). */
export function draftOrder(season: Season, teams: readonly { conference: number; division: number }[]): number[] {
  const rows = standingRows(season, teams);
  const tier = (id: number) => {
    const r = playoffResult(season, id);
    return r === 'missed' ? 0 : r === 'alive' ? 4 : r === 'runnerUp' ? 4 : r === 'champion' ? 5 : r;
  };
  const ids = teams.map((_, id) => id);
  const out: number[] = [];
  for (let t = 0; t <= 5; t++) out.push(...rankTeams(season, rows, ids.filter((id) => tier(id) === t)).reverse());
  return out;
}

/** The league's average starter rating at each position. */
export function starterAverages(league: League): Record<Position, number> {
  const sum = Object.fromEntries(POSITIONS.map((p) => [p, 0])) as Record<Position, number>;
  for (const t of league.teams) {
    const chart = depthChart(league, t.id);
    for (const pos of POSITIONS) for (const s of chart[pos].slice(0, STARTERS[pos])) sum[pos] += s.rating;
  }
  for (const pos of POSITIONS) sum[pos] /= league.teams.length * STARTERS[pos];
  return sum;
}

/** How badly a team needs each position: its weakest starter's gap below the league average (0 = fine). */
export function teamNeeds(league: League, teamId: number, avg: Record<Position, number>): Record<Position, number> {
  const chart = depthChart(league, teamId);
  return Object.fromEntries(
    POSITIONS.map((pos) => [pos, Math.max(0, ...chart[pos].slice(0, STARTERS[pos]).map((s) => avg[pos] - s.rating))]),
  ) as Record<Position, number>;
}

export interface MockPick {
  pick: number;
  /** The team picking (owns the pick) and the team it came from. */
  team: number;
  from: number;
  player: number;
  /** Picked to fill a need (else the best player available). */
  need: boolean;
}

/** The first round as the media sees it. */
export function mockDraft(league: League, season: Season, rounds = 1): MockPick[] {
  const cls = league.draftClass;
  if (!cls) return [];
  const board = boardOrder(classProspects(league, cls), (p) => mediaKnow(cls, p));
  const est = new Map(board.map((p) => [p.id, ratingEstimate(p, mediaKnow(cls, p)).mid - (SCOUT.boardPenalty[p.position] ?? 0)]));
  const order = draftOrder(season, league.teams);
  const avg = starterAverages(league);
  const needs = new Map<number, Record<Position, number>>();
  const taken = new Set<number>();
  const out: MockPick[] = [];
  for (let round = 1; round <= rounds; round++)
    for (const from of order) {
      const team = (league.picks ?? []).find((k) => k.year === cls.year && k.round === round && k.from === from)?.owner ?? from;
      if (!needs.has(team)) needs.set(team, teamNeeds(league, team, avg));
      const need = needs.get(team)!;
      const pickNo = out.length;
      const pool = board.filter((p) => !taken.has(p.id)).slice(0, MOCK.reach + 1);
      const bonus = (pos: Position) => Math.min(MOCK.maxNeedBonus, need[pos]) * (pos === 'K' || pos === 'P' ? MOCK.kickerNeedShare : 1);
      const best = pool.reduce((a, b) => (est.get(b.id)! + bonus(b.position) > est.get(a.id)! + bonus(a.position) ? b : a));
      taken.add(best.id);
      out.push({ pick: pickNo + 1, team, from, player: best.id, need: need[best.position] >= MOCK.needWords && best.id !== pool[0].id });
      need[best.position] = 0;
    }
  return out;
}
