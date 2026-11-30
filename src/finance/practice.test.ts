import { describe, expect, it } from 'vitest';
import { generateLeague } from '../league/league';
import { ACTIVE_MAX, PRACTICE_MAX } from '../players/positions';
import { ACTIVE_MIN, capHit, ensureContracts, fillRosters, isActive, minSalary, releasePlayer, startContractYear } from './contracts';
import { canDemote, canPromote, demote, PRACTICE, practiceYear, promote } from './practice';

function league(seed: number) {
  const l = generateLeague(seed);
  ensureContracts(l, seed, 1);
  return l;
}

describe('practice squads at a new season', () => {
  it('your practice deals renew; AI teams let some go and fill every squad back to five', () => {
    const l = league(11);
    // Every practice deal runs out after season 1.
    for (const t of l.teams) for (const id of t.practice) l.players[id].contract = { signed: 1, years: 1, salary: minSalary(1, true), bonus: 0, guaranteed: 0 };
    const mine = [...l.teams[0].practice];
    const before = l.players.length;
    startContractYear(l, 11, 2, { userTeamId: 0 });
    const out = practiceYear(l, 11, 2, 0);
    expect(l.teams[0].practice).toEqual(mine);
    expect(out[0].left).toEqual([]);
    const left = out.reduce((a, t) => a + t.left.length, 0);
    expect(left).toBeGreaterThan(0);
    for (const t of l.teams) {
      expect(t.practice.length).toBe(PRACTICE_MAX);
      for (const id of t.practice) {
        expect(isActive(l.players[id].contract!, 2)).toBe(true);
        expect(l.players[id].age).toBeLessThanOrEqual(PRACTICE.maxAge);
      }
    }
    // Young free agents fill spots before any made-up player (the pool had plenty after the let-gos).
    const signed = out.reduce((a, t) => a + t.signed.length, 0);
    expect(l.players.length - before).toBeLessThan(signed);
  });

  it('a whole run of seasons keeps squads full and legal', () => {
    const seed = 12;
    const l = league(seed);
    for (let y = 2; y <= 6; y++) {
      startContractYear(l, seed, y, { userTeamId: 0 });
      fillRosters(l, seed, y, 0);
      practiceYear(l, seed, y, 0);
      const seen = new Set<number>();
      for (const t of l.teams) {
        expect(t.practice.length).toBe(PRACTICE_MAX);
        for (const id of [...t.roster, ...t.practice]) {
          expect(seen.has(id)).toBe(false);
          seen.add(id);
        }
        // A practice deal's salary is the practice minimum of the season it was signed in.
        for (const id of t.practice) {
          expect(capHit(l.players[id].contract!, y)).toBeGreaterThan(0);
          expect(capHit(l.players[id].contract!, y)).toBeLessThanOrEqual(minSalary(y, true));
        }
      }
      for (const id of l.freeAgents ?? []) expect(seen.has(id)).toBe(false);
    }
  }, 30_000);
});

describe('moving players between the practice squad and the active roster', () => {
  it('promote: needs a free active spot; he gets the active minimum', () => {
    const l = league(13);
    const t = l.teams[0];
    const id = t.practice[0];
    expect(canPromote(l, 0, id, 1).ok).toBe(false); // 31 active
    releasePlayer(l, 0, t.roster[t.roster.length - 1], 1);
    expect(canPromote(l, 0, id, 1).ok).toBe(true);
    promote(l, 0, id, 1);
    expect(t.roster).toContain(id);
    expect(t.practice).not.toContain(id);
    expect(capHit(l.players[id].contract!, 1)).toBe(minSalary(1));
    expect(t.roster.length).toBe(ACTIVE_MAX);
  });

  it('move to practice: young, cheap deal, a free spot, never below the roster minimum', () => {
    const l = league(14);
    const t = l.teams[0];
    const old = t.roster.find((id) => l.players[id].age > PRACTICE.maxAge)!;
    expect(canDemote(l, 0, old, 1).ok).toBe(false);
    const young = t.roster.find((id) => l.players[id].age <= PRACTICE.maxAge)!;
    l.players[young].contract = { signed: 1, years: 2, salary: minSalary(1), bonus: 0, guaranteed: 0 };
    expect(canDemote(l, 0, young, 1).ok).toBe(false); // practice squad full
    releasePlayer(l, 0, t.practice[0], 1);
    expect(canDemote(l, 0, young, 1).ok).toBe(true);
    l.players[young].contract!.bonus = 1000;
    expect(canDemote(l, 0, young, 1).ok).toBe(false); // a bonus: not a cheap deal
    l.players[young].contract!.bonus = 0;
    demote(l, 0, young, 1);
    expect(t.practice).toContain(young);
    expect(capHit(l.players[young].contract!, 1)).toBe(minSalary(1, true));
    expect(capHit(l.players[young].contract!, 2)).toBe(minSalary(1, true));
    // At the roster minimum nobody moves down.
    while (t.roster.length > ACTIVE_MIN) releasePlayer(l, 0, t.roster[0], 1);
    releasePlayer(l, 0, t.practice[0], 1);
    const another = t.roster.find((id) => l.players[id].age <= PRACTICE.maxAge);
    if (another !== undefined) expect(canDemote(l, 0, another, 1).ok).toBe(false);
  });
});
