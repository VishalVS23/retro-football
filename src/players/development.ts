/**
 * Stage 8a: aging, development and retirement. Pure logic, no Phaser.
 *
 * Every offseason (START NEXT SEASON) each player gets a year older. Young players grow toward their
 * hidden potential (faster with good work habits and playing time), players past their peak decline
 * (speed, acceleration, agility and stamina first; reading the game holds up longer). Now and then a
 * young player breaks out (a sudden jump) or busts (his potential drops). In the season, young players
 * also move a little every few weeks. When a season ends, older players may retire.
 *
 * Attributes stay whole numbers: a change of 0.3 becomes +1 three times in ten (seeded dice), so the
 * average is right without storing fractions.
 */
import { createRng, type Rng } from '../sim/rng';
import { attributeGroup, ATTR_MAX, ATTR_MIN, ATTRIBUTE_KEYS, POSITION_WEIGHTS, type AttributeKey } from './attributes';
import { currentAbility, type Player } from './player';
import { PEAK_AGE } from './positions';
import type { League } from '../league/league';

/** Development tuning (not on-field feel, so not in feel.ts; like GEN in generate.ts). */
export const DEV = {
  salt: 0x8a0de7,
  /**
   * The share of the gap to his potential a young player closes in a full year:
   * 1 / (years to his peak + 1), never more than this (so a player one year from his peak
   * doesn't jump all the way at once).
   */
  maxShare: 0.6,
  /** Work habits: x(low .. high) from hidden professionalism + work rate (1 -> low, 20 -> high). */
  workLow: 0.65,
  workHigh: 1.35,
  /** Playing time: x(low .. high) from the share of his team's games he was rated in. */
  playLow: 0.8,
  playHigh: 1.15,
  /** Random +/- on a year's growth (share of it). */
  noise: 0.45,
  /** How much of a year's growth comes in the offseason; the rest comes in `inSeasonSteps` small steps. */
  offseasonShare: 0.75,
  inSeasonSteps: 4,
  /** Weeks after which the in-season steps happen. */
  inSeasonWeeks: [4, 8, 12, 16] as readonly number[],
  /** How growth spreads over his attributes (relative): reading the game grows most in young players. */
  readShare: 1.4,
  technicalShare: 1,
  physicalShare: 0.55,
  /** Breakouts: young players with room to grow (chance a year; extra rating points). */
  breakoutChance: 0.035,
  breakoutRoom: 1,
  breakoutGain: [1.5, 3] as [number, number],
  /** Busts: age <= bustMaxAge with at least bustRoom to grow; his potential loses this share of the gap. */
  bustChance: 0.04,
  bustMaxAge: 25,
  bustRoom: 2,
  bustLoss: [0.4, 0.8] as [number, number],
  /**
   * Decline starts once he's older than his peak age + declineAfter. Each year past that: speed,
   * acceleration, agility and stamina lose physBase + physPerYear x (years - 1) (max physMax);
   * other attributes that matter at his position lose techPerYear x years; reading the game still
   * improves a little (readGain) for readYears years past his peak.
   */
  declineAfter: 1,
  physBase: 0.6,
  physPerYear: 0.4,
  physMax: 2.5,
  techPerYear: 0.2,
  readGain: 0.25,
  readYears: 3,
  /** Leadership gained a year past age 26 (veterans lead). */
  leadershipPerYear: 0.3,
  /**
   * Retirement (decided when a season ends, for the age he'd be next season): from his peak age +
   * retireFrom on, retireBase + retirePerYear a year; a player rated under retireLowAt adds
   * retireLowPer per point below (from age 30, or anyone past his peak); always by retireMaxAge.
   */
  retireFrom: 5,
  retireBase: 0.2,
  retirePerYear: 0.18,
  retireLowAt: 10,
  retireLowPer: 0.08,
  retireLowAge: 30,
  retireMax: 0.95,
  retireMaxAge: 40,
};

const DECLINING: readonly AttributeKey[] = ['speed', 'acceleration', 'agility', 'stamina'];
const READS: readonly AttributeKey[] = ['anticipation', 'decisions', 'composure', 'vision', 'footballIQ', 'concentration'];

/** Triangular noise in (-1, 1). */
const tri = (rng: Rng) => rng.next() + rng.next() - 1;

const round1 = (v: number) => Math.round(v * 10) / 10;

/** Adds x to a whole-number attribute: the fraction becomes +1 (or -1) that often. Clamped 1-20. */
function addTo(p: Player, key: AttributeKey, x: number, rng: Rng) {
  const whole = Math.trunc(x);
  const frac = x - whole;
  const extra = frac > 0 ? (rng.next() < frac ? 1 : 0) : frac < 0 ? (rng.next() < -frac ? -1 : 0) : 0;
  p.attributes[key] = Math.min(ATTR_MAX, Math.max(ATTR_MIN, p.attributes[key] + whole + extra));
}

/** How a growth of `g` rating points spreads over his attributes, so his rating rises by about g. */
function grow(p: Player, g: number, rng: Rng) {
  const weights = POSITION_WEIGHTS[p.position];
  const share = (key: AttributeKey) => (READS.includes(key) ? DEV.readShare : attributeGroup(key) === 'physical' ? DEV.physicalShare : DEV.technicalShare);
  let wSum = 0;
  let wsSum = 0;
  for (const [key, w] of Object.entries(weights) as [AttributeKey, number][]) {
    if (!w) continue;
    wSum += w;
    // Attributes already at 20 can't take any of it: the rest goes elsewhere.
    if (p.attributes[key] < ATTR_MAX) wsSum += w * share(key);
  }
  if (wsSum <= 0) return;
  const k = (g * wSum) / wsSum;
  for (const [key, w] of Object.entries(weights) as [AttributeKey, number][]) if (w && p.attributes[key] < ATTR_MAX) addTo(p, key, k * share(key), rng);
}

/** 0..1 from two hidden / mental numbers on 1-20. */
const habit = (p: Player) => ((p.hidden.professionalism + p.attributes.workRate) / 2 - 1) / 19;

/** How fast he develops (about 1 for an average pro who plays every week). `played` = 0..1 share of games. */
export function devFactor(p: Player, played: number): number {
  const work = DEV.workLow + (DEV.workHigh - DEV.workLow) * habit(p);
  const play = DEV.playLow + (DEV.playHigh - DEV.playLow) * Math.min(1, Math.max(0, played));
  return work * play;
}

/** The rating he'd gain over a full year if things go as expected (before dice), at his current age. */
export function expectedGrowth(p: Player, played: number): number {
  const yearsToPeak = PEAK_AGE[p.position] - p.age;
  if (yearsToPeak < 0) return 0;
  const room = Math.max(0, p.potential - currentAbility(p));
  return room * Math.min(DEV.maxShare, 1 / (yearsToPeak + 1)) * devFactor(p, played);
}

export type DevEvent = 'breakout' | 'bust';

export interface DevChange {
  id: number;
  /** His age after the change (offseason: the new age). */
  age: number;
  before: number;
  after: number;
  event?: DevEvent;
}

/** Players who develop: on a team, in the free-agent pool (not prospects, not retired). */
export function developing(league: League): Player[] {
  const ids = new Set<number>(league.freeAgents ?? []);
  for (const t of league.teams) for (const id of [...t.roster, ...t.practice]) ids.add(id);
  return [...ids].map((id) => league.players[id]).filter((p) => p && p.prospect === undefined && p.retired === undefined);
}

/**
 * One player's offseason: a ratings snapshot for `year - 1` (the season just played), a year older,
 * growth (most of a year's: the rest came in the season) or decline, maybe a breakout or bust.
 */
export function developOffseason(p: Player, year: number, played: number, rng: Rng): DevChange {
  const before = currentAbility(p);
  p.history = [...(p.history ?? []).filter(([y]) => y !== year - 1), [year - 1, before]];
  let event: DevEvent | undefined;
  // Growth is judged on the year he just had (his age during it).
  if (p.age <= PEAK_AGE[p.position]) {
    const room = Math.max(0, p.potential - before);
    // Always roll both, so the dice stay in step whatever happens.
    const breakout = rng.chance(DEV.breakoutChance) && room >= DEV.breakoutRoom && p.age < PEAK_AGE[p.position];
    const bust = rng.chance(DEV.bustChance) && room >= DEV.bustRoom && p.age <= DEV.bustMaxAge;
    if (bust && !breakout) {
      p.potential = round1(p.potential - room * rng.range(DEV.bustLoss[0], DEV.bustLoss[1]));
      event = 'bust';
    } else {
      let g = expectedGrowth(p, played) * DEV.offseasonShare * (1 + tri(rng) * DEV.noise);
      if (breakout) {
        g += rng.range(DEV.breakoutGain[0], DEV.breakoutGain[1]);
        event = 'breakout';
      }
      if (g > 0) grow(p, g, rng);
    }
  }
  p.age += 1;
  const past = p.age - (PEAK_AGE[p.position] + DEV.declineAfter);
  if (past > 0) {
    const phys = Math.min(DEV.physMax, DEV.physBase + DEV.physPerYear * (past - 1));
    const weights = POSITION_WEIGHTS[p.position];
    for (const key of ATTRIBUTE_KEYS) {
      if (DECLINING.includes(key)) addTo(p, key, -phys * (1 + tri(rng) * 0.3), rng);
      else if (READS.includes(key)) {
        if (past <= DEV.readYears) addTo(p, key, DEV.readGain, rng);
      } else if (weights[key]) addTo(p, key, -DEV.techPerYear * past * (1 + tri(rng) * 0.3), rng);
    }
  }
  if (p.age > 26 && !POSITION_WEIGHTS[p.position].leadership) addTo(p, 'leadership', DEV.leadershipPerYear, rng);
  const after = currentAbility(p);
  // Potential = the best he can still reach: never below where he is; past his peak, where he is.
  p.potential = p.age > PEAK_AGE[p.position] ? after : Math.max(p.potential, after);
  return { id: p.id, age: p.age, before, after, event };
}

/** One small in-season step for a young player (no aging, no decline, no breakouts). */
export function developInSeason(p: Player, played: number, rng: Rng): DevChange | null {
  if (p.age > PEAK_AGE[p.position]) return null;
  const before = currentAbility(p);
  const g = (expectedGrowth(p, played) * (1 - DEV.offseasonShare)) / DEV.inSeasonSteps;
  const roll = 1 + tri(rng) * DEV.noise;
  if (g * roll > 0) grow(p, g * roll, rng);
  const after = currentAbility(p);
  p.potential = Math.max(p.potential, after);
  return { id: p.id, age: p.age, before, after };
}

/** Dice for one development pass (each year / week its own, so nothing else's dice move). */
export const devRng = (seed: number, year: number, step: number) => createRng((seed ^ DEV.salt ^ Math.imul(year, 0x9e3779b1) ^ Math.imul(step + 1, 0x85ebca6b)) >>> 0);

/** Share of a team's games he was rated in (0..1). */
const playedShare = (games: ReadonlyMap<number, number>, id: number, teamGames: number) => (teamGames > 0 ? Math.min(1, (games.get(id) ?? 0) / teamGames) : 0.5);

/**
 * START NEXT SEASON (`year` = the new season): everyone a year older, growth / decline. `games` =
 * games rated last season by player id (`teamGames` = a team's games, e.g. 17). Rookies drafted for
 * this season (and undrafted ones) don't age: they were made at the right age.
 */
export function offseasonDevelopment(league: League, seed: number, year: number, games: ReadonlyMap<number, number>, teamGames: number): DevChange[] {
  if (league.developed !== undefined && league.developed >= year) return [];
  league.developed = year;
  const rng = devRng(seed, year, 0);
  const out: DevChange[] = [];
  for (const p of developing(league).sort((a, b) => a.id - b.id)) {
    if (p.drafted?.year === year || p.undrafted === year) continue;
    out.push(developOffseason(p, year, playedShare(games, p.id, teamGames), rng));
  }
  return out;
}

/** After an in-season week in DEV.inSeasonWeeks: young players move a little. */
export function inSeasonDevelopment(league: League, seed: number, year: number, week: number, games: ReadonlyMap<number, number>, teamGames: number): DevChange[] {
  if (!DEV.inSeasonWeeks.includes(week)) return [];
  const rng = devRng(seed, year, week);
  const out: DevChange[] = [];
  for (const p of developing(league).sort((a, b) => a.id - b.id)) {
    const c = developInSeason(p, playedShare(games, p.id, teamGames), rng);
    if (c) out.push(c);
  }
  return out;
}

/** His chance of retiring when a season ends, judged on the age he'd be next season. */
export function retireChance(p: Player): number {
  const next = p.age + 1;
  if (next >= DEV.retireMaxAge) return 1;
  const peak = PEAK_AGE[p.position];
  let c = 0;
  const over = next - (peak + DEV.retireFrom);
  if (over >= 0) c += DEV.retireBase + DEV.retirePerYear * over;
  const r = currentAbility(p);
  if (r < DEV.retireLowAt && (next >= DEV.retireLowAge || next > peak)) c += (DEV.retireLowAt - r) * DEV.retireLowPer;
  return Math.min(DEV.retireMax, c);
}

export interface Retirement {
  id: number;
  /** His team (-1 = a free agent). */
  team: number;
  age: number;
  rating: number;
}

/**
 * When a season ends (`year` = the season just finished): older players may retire. They leave their
 * team (no dead money: the rest of the contract just ends) or the free-agent pool; their profile and
 * stats stay (`retired` = year). Once a season.
 */
export function seasonRetirements(league: League, seed: number, year: number): Retirement[] {
  if (league.retiredYear !== undefined && league.retiredYear >= year) return [];
  league.retiredYear = year;
  const rng = devRng(seed, year, 99);
  const teamOf = new Map<number, number>();
  for (const t of league.teams) for (const id of [...t.roster, ...t.practice]) teamOf.set(id, t.id);
  const out: Retirement[] = [];
  for (const p of developing(league).sort((a, b) => a.id - b.id)) {
    // Always roll, so the dice stay in step.
    if (!(rng.next() < retireChance(p))) continue;
    // A rookie drafted for next season never retires (he hasn't played yet).
    if (p.drafted?.year === year + 1 || p.undrafted === year + 1) continue;
    const team = teamOf.get(p.id) ?? -1;
    out.push({ id: p.id, team, age: p.age, rating: currentAbility(p) });
    retire(league, p, year);
  }
  return out;
}

/** Takes him out of the game: off his team / the pool, contract and deals gone. */
export function retire(league: League, p: Player, year: number) {
  for (const t of league.teams) {
    if (t.roster.includes(p.id)) t.roster = t.roster.filter((id) => id !== p.id);
    if (t.practice.includes(p.id)) t.practice = t.practice.filter((id) => id !== p.id);
    if (t.block?.includes(p.id)) t.block = t.block.filter((id) => id !== p.id);
  }
  league.freeAgents = (league.freeAgents ?? []).filter((id) => id !== p.id);
  if (league.talks) delete league.talks[p.id];
  delete p.contract;
  delete p.extension;
  delete p.promise;
  delete p.demand;
  delete p.faSince;
  p.retired = year;
}

/** A damaged ratings history is dropped (only [season, rating] pairs). */
export function sanitizeHistory(p: Player) {
  if (p.history === undefined) return;
  if (!Array.isArray(p.history)) {
    delete p.history;
    return;
  }
  p.history = p.history.filter((e) => Array.isArray(e) && e.length === 2 && Number.isInteger(e[0]) && typeof e[1] === 'number' && Number.isFinite(e[1]));
}
