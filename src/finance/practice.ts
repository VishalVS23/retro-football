/**
 * Practice squads (Stage 6c-3a). Pure logic, no Phaser.
 *
 * Each team has up to PRACTICE_MAX young players on practice deals (the practice minimum). At a new
 * season AI teams keep the young ones still growing and let the rest go to the free-agent pool, then
 * fill empty spots with the best young free agents (their own, imperfect read of potential), else a
 * young street player. The user's practice deals renew as before, and the user can PROMOTE a practice
 * player to the active roster (an active minimum deal for the seasons he had left) or MOVE a cheap
 * young active player TO PRACTICE.
 */
import { createRng } from '../sim/rng';
import { currentAbility, type Player } from '../players/player';
import { generatePlayer } from '../players/generate';
import { ACTIVE_MAX, PRACTICE_MAX } from '../players/positions';
import type { League } from '../league/league';
import { ACTIVE_MIN, capHit, capSheet, lastYear, minSalary, type Contract, type ReleaseCheck } from './contracts';

export const PRACTICE = {
  /** Only players this young or younger go on a practice squad. */
  maxAge: 25,
  /** AI teams keep an expiring practice player with this chance if he's young and still growing by keepGrowth+. */
  keepChance: 0.6,
  keepGrowth: 1,
  /** AI teams' read of a prospect: (rating + potential) / 2, +/- this. */
  readNoise: 1.5,
  /** Street prospects when the pool has nobody: quality and age. */
  streetQuality: [6, 9.5] as [number, number],
  streetAge: [21, 23] as [number, number],
  /** Moving a player to practice: only on a cheap deal (cap hit at most this many active minimums, no bonus or guarantees). */
  demoteHitMax: 2,
};

const PRACTICE_SALT = 0x9a3c71;

/** A practice-squad deal: the practice minimum, through `through` (at least this season). */
export function practiceDeal(year: number, through: number): Contract {
  return { signed: year, years: Math.max(1, through - year + 1), salary: minSalary(year, true), bonus: 0, guaranteed: 0 };
}

/** Removes him from the pool (if there) and puts him on a practice squad. */
function toPractice(league: League, teamId: number, p: Player, c: Contract) {
  p.contract = c;
  delete p.faSince;
  league.freeAgents = (league.freeAgents ?? []).filter((id) => id !== p.id);
  league.teams[teamId].practice = [...league.teams[teamId].practice, p.id];
}

/**
 * A new season's practice squads (after `startContractYear`): AI teams keep or let go of expiring
 * practice players, then every team (the user's too) fills its empty spots. Returns who left and
 * who was signed, per team.
 */
export function practiceYear(league: League, seed: number, year: number, userTeamId: number | null): { left: number[]; signed: number[] }[] {
  const rng = createRng((seed ^ PRACTICE_SALT ^ Math.imul(year, 0x27d4eb2f)) >>> 0);
  const out = league.teams.map(() => ({ left: [] as number[], signed: [] as number[] }));
  for (const t of league.teams) {
    for (const id of [...t.practice]) {
      const p = league.players[id];
      if (p.contract && lastYear(p.contract) >= year) continue;
      const keep = t.id === userTeamId || (p.age <= PRACTICE.maxAge && p.potential - currentAbility(p) >= PRACTICE.keepGrowth && rng.next() < PRACTICE.keepChance);
      if (keep) {
        p.contract = practiceDeal(year, year + rng.int(0, 1));
        continue;
      }
      delete p.contract;
      p.faSince = year;
      t.practice = t.practice.filter((x) => x !== id);
      league.freeAgents = [...(league.freeAgents ?? []).filter((x) => x !== id), id];
      out[t.id].left.push(id);
    }
  }
  // Fill empty spots: teams with the most to fill pick first, one at a time.
  for (let round = 0; round < PRACTICE_MAX; round++) {
    const order = league.teams.filter((t) => t.practice.length < PRACTICE_MAX).sort((a, b) => a.practice.length - b.practice.length || a.id - b.id);
    for (const t of order) {
      const read = (p: Player) => (currentAbility(p) + p.potential) / 2 + rng.range(-PRACTICE.readNoise, PRACTICE.readNoise);
      const pool = (league.freeAgents ?? [])
        .map((id) => league.players[id])
        .filter((p) => p.age <= PRACTICE.maxAge && !out[t.id].left.includes(p.id))
        .map((p) => ({ p, v: read(p) }))
        .sort((a, b) => b.v - a.v);
      let p = pool[0]?.p;
      if (!p) {
        const positions = ['QB', 'RB', 'WR', 'TE', 'OL', 'DL', 'LB', 'CB', 'S'] as const;
        p = generatePlayer(rng, { id: league.players.length, position: positions[rng.int(0, positions.length - 1)], quality: rng.range(...PRACTICE.streetQuality), age: rng.int(...PRACTICE.streetAge) });
        league.players.push(p);
      }
      toPractice(league, t.id, p, practiceDeal(year, year + rng.int(0, 1)));
      out[t.id].signed.push(p.id);
    }
  }
  return out;
}

/** Can he move up from the practice squad (a free active spot, and the cap room for the minimum)? */
export function canPromote(league: League, teamId: number, playerId: number, year: number): ReleaseCheck {
  const t = league.teams[teamId];
  if (!t.practice.includes(playerId)) return { ok: false, reason: 'NOT ON THE PRACTICE SQUAD' };
  if (t.roster.length >= ACTIVE_MAX) return { ok: false, reason: `THE ACTIVE ROSTER IS FULL (${ACTIVE_MAX})` };
  const p = league.players[playerId];
  const more = minSalary(year) - (p.contract ? capHit(p.contract, year) : 0);
  if (capSheet(league, teamId, year).space < more) return { ok: false, reason: 'NOT ENOUGH CAP ROOM FOR THE MINIMUM SALARY' };
  return { ok: true };
}

/** Moves him up: the active minimum for the seasons his practice deal had left. */
export function promote(league: League, teamId: number, playerId: number, year: number): void {
  const t = league.teams[teamId];
  const p = league.players[playerId];
  const through = p.contract ? Math.max(year, lastYear(p.contract)) : year;
  p.contract = { signed: year, years: through - year + 1, salary: minSalary(year), bonus: 0, guaranteed: 0 };
  t.practice = t.practice.filter((id) => id !== playerId);
  t.roster = [...t.roster, playerId];
}

/** Can he move down to the practice squad (young, a cheap deal, a free spot, the roster stays above its minimum)? */
export function canDemote(league: League, teamId: number, playerId: number, year: number): ReleaseCheck {
  const t = league.teams[teamId];
  const p = league.players[playerId];
  if (!t.roster.includes(playerId)) return { ok: false, reason: 'NOT ON THE ACTIVE ROSTER' };
  if (p.age > PRACTICE.maxAge) return { ok: false, reason: `ONLY PLAYERS ${PRACTICE.maxAge} OR YOUNGER` };
  if (t.practice.length >= PRACTICE_MAX) return { ok: false, reason: `THE PRACTICE SQUAD IS FULL (${PRACTICE_MAX})` };
  if (t.roster.length <= ACTIVE_MIN) return { ok: false, reason: `THE ROSTER IS AT ITS MINIMUM (${ACTIVE_MIN})` };
  const c = p.contract;
  if (!c || c.bonus > 0 || c.guaranteed > 0 || capHit(c, year) > minSalary(year) * PRACTICE.demoteHitMax || p.extension) return { ok: false, reason: 'ONLY PLAYERS ON A CHEAP DEAL (NO BONUS OR GUARANTEES)' };
  return { ok: true };
}

/** Moves him down: a practice deal for the seasons he had left. */
export function demote(league: League, teamId: number, playerId: number, year: number): void {
  const t = league.teams[teamId];
  const p = league.players[playerId];
  p.contract = practiceDeal(year, p.contract ? Math.max(year, lastYear(p.contract)) : year);
  delete p.promise;
  t.roster = t.roster.filter((id) => id !== playerId);
  t.practice = [...t.practice, playerId];
}
