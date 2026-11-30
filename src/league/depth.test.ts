import { describe, expect, it } from 'vitest';
import { generateLeague, teamRatings } from './league';
import { depthOrder, isManual, moveInDepth, resetDepth, sanitizeDepth } from './depth';
import { offenseLineup } from './lineup';
import { simTeam } from './simTeams';
import { rosterRows } from './rosterView';
import { ensureContracts, releasePlayer } from '../finance/contracts';
import { generatePlayer } from '../players/generate';
import { createRng } from '../sim/rng';

describe('depth chart', () => {
  it('moving QB2 up makes him the starter everywhere; other teams are untouched', () => {
    const l = generateLeague(21);
    const [qb1, qb2] = depthOrder(l, 0, 'QB');
    const before = teamRatings(l, 0).overall;
    const other = offenseLineup(l, 1).qb.id;
    expect(moveInDepth(l, 0, 'QB', qb2, -1)).toBe(true);
    expect(depthOrder(l, 0, 'QB')).toEqual([qb2, qb1]);
    expect(offenseLineup(l, 0).qb.id).toBe(qb2);
    expect(simTeam(l, 0).offense.qb.id).toBe(qb2);
    expect(rosterRows(l, 0).find((r) => r.slot === 'QB1')!.player.id).toBe(qb2);
    expect(teamRatings(l, 0).overall).toBeLessThanOrEqual(before); // a worse QB starts
    expect(offenseLineup(l, 1).qb.id).toBe(other);
    expect(isManual(l.teams[0], 'QB')).toBe(true);
    expect(isManual(l.teams[0], 'WR')).toBe(false);
    // Can't move past the ends.
    expect(moveInDepth(l, 0, 'QB', qb2, -1)).toBe(false);
    expect(moveInDepth(l, 0, 'QB', qb1, 1)).toBe(false);
  });

  it('new players go to the bottom of a set order; players who leave drop out; reset = best first', () => {
    const l = generateLeague(22);
    ensureContracts(l, 22, 1);
    const wrs = depthOrder(l, 0, 'WR');
    moveInDepth(l, 0, 'WR', wrs[wrs.length - 1], -1);
    const set = depthOrder(l, 0, 'WR');
    // A star WR arrives: he goes to the bottom until moved.
    const star = generatePlayer(createRng(5), { id: l.players.length, position: 'WR', quality: 19, age: 26 });
    l.players.push(star);
    l.teams[0].roster.push(star.id);
    expect(depthOrder(l, 0, 'WR')).toEqual([...set, star.id]);
    // One leaves: the rest keep their order.
    releasePlayer(l, 0, set[0], 1);
    expect(depthOrder(l, 0, 'WR')).toEqual([...set.slice(1), star.id]);
    resetDepth(l, 0, 'WR');
    expect(depthOrder(l, 0, 'WR')[0]).toBe(star.id);
    expect(l.teams[0].depth).toBeUndefined();
  });

  it('a damaged saved order is cleaned up', () => {
    const l = generateLeague(23);
    const t = l.teams[0];
    (t as unknown as { depth: unknown }).depth = { QB: [1, 'x'], WR: [2, 3], XX: [1] };
    sanitizeDepth(t, l.players.length);
    expect(t.depth).toEqual({ WR: [2, 3] });
  });
});
