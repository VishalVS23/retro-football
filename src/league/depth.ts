/**
 * The user's depth chart (after Stage 6c): the order of the players at each position. Pure logic.
 *
 * A team with no order at a position plays its best-rated players there (`depthChart`'s default).
 * Once the user moves someone, that position keeps the user's order (`Team.depth[pos]`, player ids);
 * players not in it (new signings, promotions) come after it, best first. Players who left the
 * team simply drop out. AI teams never have an order.
 */
import { POSITIONS, type Position } from '../players/positions';
import { depthChart, type League, type Team } from './league';

/** The players at a position (natural position only) in the order they play now. */
export function depthOrder(league: League, teamId: number, pos: Position): number[] {
  return depthChart(league, teamId)
    [pos].filter((s) => !s.filler && s.player.position === pos)
    .map((s) => s.player.id);
}

export const isManual = (team: Team, pos: Position) => !!team.depth?.[pos];

/** Moves a player one place up (-1) or down (+1) at his position. Returns false if he can't move. */
export function moveInDepth(league: League, teamId: number, pos: Position, playerId: number, dir: -1 | 1): boolean {
  const order = depthOrder(league, teamId, pos);
  const i = order.indexOf(playerId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return false;
  [order[i], order[j]] = [order[j], order[i]];
  const t = league.teams[teamId];
  t.depth = { ...(t.depth ?? {}), [pos]: order };
  return true;
}

/** Back to best-rated first at a position. */
export function resetDepth(league: League, teamId: number, pos: Position): void {
  const t = league.teams[teamId];
  if (!t.depth) return;
  delete t.depth[pos];
  if (!Object.keys(t.depth).length) delete t.depth;
}

/** A light check of a saved order (bad entries dropped). */
export function sanitizeDepth(team: Team, players: number): void {
  const d = team.depth;
  if (d === undefined) return;
  if (!d || typeof d !== 'object') {
    delete team.depth;
    return;
  }
  for (const [k, v] of Object.entries(d)) {
    if (!POSITIONS.includes(k as Position) || !Array.isArray(v) || !v.every((id) => Number.isInteger(id) && id >= 0 && id < players)) delete d[k as Position];
  }
  if (!Object.keys(d).length) delete team.depth;
}
